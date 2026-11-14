import base64
import binascii
import hashlib
import json
import logging
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from google import genai
from google.genai import types
from pydantic import BaseModel, EmailStr, Field, ValidationError, field_validator
from pymongo import MongoClient
from pymongo.errors import DuplicateKeyError, PyMongoError

logger = logging.getLogger(__name__)

load_dotenv(Path(__file__).with_name(".env"))

app = FastAPI(title="TOPIQ API")
cors_origins = [
    origin.strip().rstrip("/")
    for origin in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173",
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)

password_hasher = PasswordHasher()
bearer_scheme = HTTPBearer(auto_error=False)
mongo_client: MongoClient | None = None
mongo_database: Any | None = None


class Credentials(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class RegistrationCredentials(Credentials):
    username: str = Field(min_length=2, max_length=40)

    @field_validator("username")
    @classmethod
    def username_must_not_be_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Please enter a username.")
        return value


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class ProfilePictureRequest(BaseModel):
    image_data: str | None = Field(default=None, max_length=2_800_000)


class GenerateRequest(BaseModel):
    category: str = Field(min_length=1, max_length=100)
    difficulty: Literal["Beginner", "Intermediate", "Advanced"] = "Intermediate"
    exclude_topics: list[str] = Field(default_factory=list, max_length=10)

    @field_validator("category")
    @classmethod
    def category_must_not_be_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Please enter a learning category.")
        return value

    @field_validator("exclude_topics")
    @classmethod
    def trim_excluded_topics(cls, topics: list[str]) -> list[str]:
        return [topic.strip()[:120] for topic in topics if topic.strip()]


class TopicResponse(BaseModel):
    topic: str = Field(min_length=1, max_length=120)
    explanation: str = Field(min_length=1, max_length=400)
    difficulty: Literal["Beginner", "Intermediate", "Advanced"] = "Intermediate"


class GeneratedTopicContent(BaseModel):
    topic: str = Field(min_length=1, max_length=120)
    explanation: str = Field(min_length=1, max_length=400)
    difficulty: Literal["Beginner", "Intermediate", "Advanced"]


class SelectTopicRequest(TopicResponse):
    category: str = Field(min_length=1, max_length=100)


class MarkLearnedRequest(BaseModel):
    topic_id: str = Field(min_length=1, max_length=64)


def get_database() -> Any:
    global mongo_client, mongo_database

    uri = os.getenv("MONGODB_URI", "").strip()
    database_name = os.getenv("MONGODB_DATABASE", "").strip()
    if not uri or not database_name:
        raise HTTPException(
            status_code=503,
            detail="MongoDB is not configured. Set MONGODB_URI and MONGODB_DATABASE in backend/.env.",
        )

    try:
        if mongo_client is None or mongo_database is None:
            mongo_client = MongoClient(uri, serverSelectionTimeoutMS=5000)
            mongo_client.admin.command("ping")
            mongo_database = mongo_client[database_name]
            mongo_database.users.create_index("email", unique=True)
        return mongo_database
    except PyMongoError as exc:
        logger.warning("MongoDB connection failed (%s)", type(exc).__name__)
        if mongo_client is not None:
            mongo_client.close()
        mongo_client = None
        mongo_database = None
        raise HTTPException(
            status_code=503,
            detail="Could not connect to MongoDB. Check MONGODB_URI and your network access settings.",
        ) from exc


def normalize_topic(topic: str) -> str:
    return re.sub(r"\W+", "", topic.casefold(), flags=re.UNICODE)


def with_topic_difficulty(topic: dict[str, Any]) -> dict[str, Any]:
    normalized = dict(topic)
    if normalized.get("difficulty") not in {"Beginner", "Intermediate", "Advanced"}:
        normalized["difficulty"] = "Intermediate"
    return normalized


def build_learning_analytics(learned_topics: list[dict[str, Any]]) -> dict[str, int]:
    counts = {"beginner": 0, "intermediate": 0, "advanced": 0}
    for topic in learned_topics:
        difficulty = with_topic_difficulty(topic)["difficulty"].lower()
        counts[difficulty] += 1
    return {
        "total_learned": sum(counts.values()),
        **counts,
    }


def create_access_token(user_id: str) -> str:
    secret = os.getenv("JWT_SECRET", "").strip()
    if len(secret) < 32:
        raise HTTPException(
            status_code=503,
            detail="Authentication is not configured. Set JWT_SECRET in backend/.env to a random value of at least 32 characters.",
        )
    now = datetime.now(timezone.utc)
    return jwt.encode(
        {"sub": user_id, "iat": now, "exp": now + timedelta(days=7)},
        secret,
        algorithm="HS256",
    )


def build_auth_response(user_id: str, email: str, username: str) -> dict[str, str]:
    return {
        "access_token": create_access_token(user_id),
        "token_type": "bearer",
        "email": email,
        "username": username,
    }


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict[str, Any]:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Please log in to continue.")

    secret = os.getenv("JWT_SECRET", "").strip()
    if len(secret) < 32:
        raise HTTPException(status_code=503, detail="Authentication is not configured.")

    try:
        payload = jwt.decode(credentials.credentials, secret, algorithms=["HS256"])
        user_id = payload.get("sub")
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="Your session expired. Please log in again.") from exc

    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid login session.")

    database = get_database()
    user = database.users.find_one(
        {"_id": user_id},
        {"email": 1, "username": 1, "profile_picture_data": 1, "profile_picture_hash": 1},
    )
    if user is None:
        raise HTTPException(status_code=401, detail="This account no longer exists.")
    database.topics.update_one(
        {"_id": user_id},
        {"$setOnInsert": {"active_topic": None, "learned_topics": []}},
        upsert=True,
    )
    username = user.get("username") or user["email"].split("@", 1)[0]
    return {
        "id": user_id,
        "email": user["email"],
        "username": username,
        "profile_picture_data": user.get("profile_picture_data"),
        "profile_picture_hash": user.get("profile_picture_hash"),
    }


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/auth/register")
def register(credentials: RegistrationCredentials) -> dict[str, str]:
    database = get_database()
    email = str(credentials.email).strip().lower()
    username = credentials.username.strip()
    user_id = str(uuid.uuid4())
    access_token = create_access_token(user_id)
    try:
        database.users.insert_one(
            {
                "_id": user_id,
                "email": email,
                "username": username,
                "password_hash": password_hasher.hash(credentials.password),
                "created_at": datetime.now(timezone.utc),
            }
        )
    except DuplicateKeyError as exc:
        raise HTTPException(status_code=409, detail="An account with this email already exists.") from exc

    database.topics.insert_one(
        {"_id": user_id, "active_topic": None, "learned_topics": []}
    )
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "email": email,
        "username": username,
    }


@app.post("/api/auth/login")
def login(credentials: Credentials) -> dict[str, str]:
    database = get_database()
    email = str(credentials.email).strip().lower()
    user = database.users.find_one({"email": email})
    if user is None:
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    try:
        password_hasher.verify(user["password_hash"], credentials.password)
    except VerificationError as exc:
        raise HTTPException(status_code=401, detail="Email or password is incorrect.") from exc

    database.topics.update_one(
        {"_id": user["_id"]},
        {"$setOnInsert": {"active_topic": None, "learned_topics": []}},
        upsert=True,
    )
    username = user.get("username") or user["email"].split("@", 1)[0]
    return build_auth_response(user["_id"], user["email"], username)


@app.get("/api/auth/me")
def current_user(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {
        "email": user["email"],
        "username": user["username"],
        "profile_picture_data": user.get("profile_picture_data"),
        "profile_picture_hash": user.get("profile_picture_hash"),
    }


@app.put("/api/auth/profile-picture")
def update_profile_picture(
    request: ProfilePictureRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str | None]:
    database = get_database()
    update: dict[str, Any]
    profile_picture_data = request.image_data
    profile_picture_hash = None

    if profile_picture_data is None:
        update = {"$unset": {"profile_picture_data": "", "profile_picture_hash": ""}}
    else:
        image_match = re.fullmatch(
            r"data:(image/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]*={0,2})",
            profile_picture_data,
        )
        if image_match is None:
            raise HTTPException(status_code=400, detail="Choose a valid profile picture.")
        try:
            mime_type, encoded_data = image_match.groups()
            image_bytes = base64.b64decode(encoded_data, validate=True)
        except (ValueError, binascii.Error) as exc:
            raise HTTPException(status_code=400, detail="Choose a valid profile picture.") from exc

        valid_signatures = {
            "image/png": image_bytes.startswith(b"\x89PNG\r\n\x1a\n"),
            "image/jpeg": image_bytes.startswith(b"\xff\xd8\xff"),
            "image/gif": image_bytes.startswith((b"GIF87a", b"GIF89a")),
            "image/webp": image_bytes.startswith(b"RIFF") and image_bytes[8:12] == b"WEBP",
        }
        if (
            mime_type not in valid_signatures
            or not valid_signatures[mime_type]
            or not image_bytes
            or len(image_bytes) > 2 * 1024 * 1024
        ):
            raise HTTPException(
                status_code=400,
                detail="Use a PNG, JPEG, GIF, or WebP image smaller than 2 MB.",
            )

        profile_picture_hash = hashlib.sha256(image_bytes).hexdigest()
        update = {
            "$set": {
                "profile_picture_data": profile_picture_data,
                "profile_picture_hash": profile_picture_hash,
            }
        }

    try:
        result = database.users.update_one({"_id": user["id"]}, update)
    except PyMongoError as exc:
        logger.error("Profile picture update failed (type=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=503,
            detail="Could not update your profile picture. Please try again.",
        ) from exc

    if result.matched_count != 1:
        raise HTTPException(status_code=404, detail="This account no longer exists.")
    return {
        "profile_picture_data": profile_picture_data,
        "profile_picture_hash": profile_picture_hash,
    }


@app.put("/api/auth/password")
def change_password(
    request: ChangePasswordRequest,
    user: dict[str, str] = Depends(get_current_user),
) -> dict[str, str]:
    if request.current_password == request.new_password:
        raise HTTPException(
            status_code=400,
            detail="Your new password must be different from your current password.",
        )

    database = get_database()
    account = database.users.find_one({"_id": user["id"]}, {"password_hash": 1})
    if account is None:
        raise HTTPException(status_code=404, detail="This account no longer exists.")
    try:
        password_hasher.verify(account["password_hash"], request.current_password)
    except VerificationError as exc:
        raise HTTPException(status_code=400, detail="Your current password is incorrect.") from exc

    try:
        result = database.users.update_one(
            {"_id": user["id"]},
            {"$set": {"password_hash": password_hasher.hash(request.new_password)}},
        )
    except PyMongoError as exc:
        logger.error("Password update failed (type=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=503,
            detail="Could not update your password. Please try again.",
        ) from exc

    if result.matched_count != 1:
        raise HTTPException(status_code=404, detail="This account no longer exists.")
    return {"message": "Your password has been updated successfully."}


@app.delete("/api/auth/account")
def delete_account(user: dict[str, str] = Depends(get_current_user)) -> dict[str, str]:
    database = get_database()
    try:
        database.topics.delete_one({"_id": user["id"]})
        result = database.users.delete_one({"_id": user["id"]})
    except PyMongoError as exc:
        logger.error("Account deletion failed (type=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=503,
            detail="Could not fully delete your account. Please try again.",
        ) from exc

    if result.deleted_count != 1:
        raise HTTPException(status_code=404, detail="This account no longer exists.")
    return {"message": "Your account and learning data have been deleted."}


@app.post("/api/generate", response_model=TopicResponse)
def generate_topic(
    request: GenerateRequest,
    user: dict[str, str] = Depends(get_current_user),
) -> TopicResponse:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "your_api_key_here":
        raise HTTPException(
            status_code=503,
            detail="Gemini API key is not configured. Add it to backend/.env and restart the server.",
        )

    database = get_database()
    topic_state = database.topics.find_one({"_id": user["id"]}) or {}
    learned_topics = topic_state.get("learned_topics", [])
    learned_names = [topic["topic"] for topic in learned_topics]
    excluded_names = list(dict.fromkeys(learned_names + request.exclude_topics))
    excluded = ""
    if excluded_names:
        excluded = (
            "\nDo not repeat or closely paraphrase these topics already learned or "
            "recently shown to this user: "
            + json.dumps(excluded_names)
        )

    difficulty_guidance = {
        "Beginner": (
            "Beginner: choose a foundational concept and explain it using accessible "
            "language, prerequisites-free framing, and a simple core idea. Avoid "
            "advanced terminology and implementations."
        ),
        "Intermediate": (
            "Intermediate: choose a practical application or deeper concept that "
            "builds on fundamentals. Include how it is used, meaningful trade-offs, "
            "or a hands-on implementation angle."
        ),
        "Advanced": (
            "Advanced: choose a genuinely complex concept involving architecture, "
            "optimization, difficult trade-offs, or advanced implementation. Assume "
            "strong fundamentals and explain the sophisticated challenge involved."
        ),
    }
    prompt = (
        "Generate exactly one fresh, specific, factual learning topic in the category "
        "below. Choose a well-established, focused concept someone can explore in a "
        "study session, not a broad category, vague idea, or invented term. Match both "
        "the topic's actual prerequisite depth and its explanation to the requested "
        "difficulty; do not merely relabel a topic at another level. Explain clearly "
        "what it is and why it is worth learning. Return a JSON object with exactly "
        'three fields: string "topic", string "explanation", and "difficulty" set '
        "to the requested difficulty only when the topic genuinely matches it. "
        f"\nCategory: {request.category}"
        f"\nRequested difficulty: {request.difficulty}. "
        f"{difficulty_guidance[request.difficulty]}"
        f"{excluded}"
    )

    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=60_000),
    )
    try:
        for attempt in range(5):
            try:
                result = client.models.generate_content(
                    model="gemini-3.1-flash-lite",
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        response_schema=GeneratedTopicContent,
                        max_output_tokens=300,
                    ),
                )
            except Exception as exc:
                status_code = getattr(exc, "code", None)
                logger.warning(
                    "Gemini request failed (status=%s, type=%s)",
                    status_code,
                    type(exc).__name__,
                )
                if status_code in (400, 401, 403):
                    detail = "Gemini rejected the API key. Check that it is valid and enabled for the Gemini API."
                elif status_code == 404:
                    detail = "The configured Gemini model is unavailable. Update the backend model and restart the server."
                elif status_code == 429:
                    detail = "Gemini's rate limit or quota was reached. Wait a little and try again."
                elif status_code in (408, 504):
                    detail = "Gemini took too long to respond. Please try again."
                elif status_code == 503:
                    detail = "Gemini is temporarily unavailable. Please try again in a moment."
                else:
                    detail = "Could not connect to Gemini. Check your internet connection and try again."
                raise HTTPException(status_code=502, detail=detail) from exc

            try:
                if not result.text:
                    raise ValueError("Gemini returned an empty response.")
                generated = GeneratedTopicContent.model_validate_json(result.text)
            except (ValidationError, ValueError) as exc:
                logger.warning(
                    "Gemini returned an invalid topic structure (attempt=%s, type=%s)",
                    attempt + 1,
                    type(exc).__name__,
                )
                if attempt == 4:
                    raise HTTPException(
                        status_code=502,
                        detail="Gemini could not return a valid topic. Please try again.",
                    ) from exc
                prompt += (
                    "\nThe previous response did not match the required JSON schema. "
                    "Return exactly one valid topic object matching the schema."
                )
                continue

            if generated.difficulty != request.difficulty:
                prompt += (
                    f"\nThe previous topic did not genuinely match {request.difficulty}. "
                    "Generate a different topic at the requested level and label it "
                    "with that exact difficulty."
                )
                continue

            if normalize_topic(generated.topic) not in {
                normalize_topic(name) for name in excluded_names
            }:
                return TopicResponse(
                    topic=generated.topic,
                    explanation=generated.explanation,
                    difficulty=generated.difficulty,
                )
            prompt += (
                f'\nThe topic "{generated.topic}" was already shown or learned. '
                "Generate a different topic at the requested difficulty."
            )

        raise HTTPException(
            status_code=503,
            detail="Gemini could not generate a fresh topic at the selected difficulty. Please try again.",
        )
    finally:
        client.close()


@app.get("/api/topics/active")
def get_active_topic(user: dict[str, str] = Depends(get_current_user)) -> dict[str, Any]:
    database = get_database()
    state = database.topics.find_one({"_id": user["id"]}) or {}
    topic = state.get("active_topic")
    return {"topic": with_topic_difficulty(topic) if topic else None}


@app.get("/api/topics/learned")
def get_learned_topics(user: dict[str, str] = Depends(get_current_user)) -> dict[str, Any]:
    database = get_database()
    state = database.topics.find_one({"_id": user["id"]}) or {}
    return {"topics": [with_topic_difficulty(topic) for topic in state.get("learned_topics", [])]}


@app.get("/api/topics/analytics")
def get_learning_analytics(user: dict[str, str] = Depends(get_current_user)) -> dict[str, int]:
    database = get_database()
    state = database.topics.find_one({"_id": user["id"]}) or {}
    return build_learning_analytics(state.get("learned_topics", []))


@app.get("/api/topics/activity")
def get_learning_activity(user: dict[str, str] = Depends(get_current_user)) -> dict[str, Any]:
    database = get_database()
    state = database.topics.find_one({"_id": user["id"]}) or {}
    today = datetime.now(timezone.utc).date()
    first_day = today - timedelta(days=370)
    daily_counts: dict[str, int] = {}

    for topic in state.get("learned_topics", []):
        learned_at = topic.get("learned_at") or topic.get("selected_at")
        if isinstance(learned_at, datetime):
            if learned_at.tzinfo is None:
                learned_at = learned_at.replace(tzinfo=timezone.utc)
            learned_day = learned_at.astimezone(timezone.utc).date()
        elif isinstance(learned_at, str):
            try:
                parsed_date = datetime.fromisoformat(learned_at.replace("Z", "+00:00"))
                if parsed_date.tzinfo is None:
                    parsed_date = parsed_date.replace(tzinfo=timezone.utc)
                learned_day = parsed_date.astimezone(timezone.utc).date()
            except ValueError:
                continue
        else:
            continue

        if first_day <= learned_day <= today:
            day_key = learned_day.isoformat()
            daily_counts[day_key] = daily_counts.get(day_key, 0) + 1

    return {"daily_counts": daily_counts}


@app.post("/api/topics/select")
def select_topic(
    request: SelectTopicRequest,
    user: dict[str, str] = Depends(get_current_user),
) -> dict[str, Any]:
    database = get_database()
    normalized = normalize_topic(request.topic)
    selected = {
        "id": str(uuid.uuid4()),
        "topic": request.topic.strip(),
        "explanation": request.explanation.strip(),
        "difficulty": request.difficulty,
        "category": request.category.strip(),
        "selected_at": datetime.now(timezone.utc),
        "normalized_topic": normalized,
    }
    result = database.topics.update_one(
        {
            "_id": user["id"],
            "learned_topics.normalized_topic": {"$ne": normalized},
        },
        {"$set": {"active_topic": selected}},
    )
    if result.matched_count == 0:
        raise HTTPException(
            status_code=409,
            detail="You have already learned this topic, so it cannot be selected again.",
        )
    return {"topic": selected}


@app.post("/api/topics/learned")
def mark_topic_learned(
    request: MarkLearnedRequest,
    user: dict[str, str] = Depends(get_current_user),
) -> dict[str, Any]:
    database = get_database()
    learned_at = datetime.now(timezone.utc)
    result = database.topics.find_one_and_update(
        {
            "_id": user["id"],
            "active_topic.id": request.topic_id,
        },
        [
            {
                "$set": {
                    "learned_topics": {
                        "$concatArrays": [
                            {"$ifNull": ["$learned_topics", []]},
                            [{
                                "$mergeObjects": [
                                    "$active_topic",
                                    {
                                        "difficulty": {
                                            "$ifNull": ["$active_topic.difficulty", "Intermediate"]
                                        },
                                        "learned_at": learned_at,
                                    },
                                ]
                            }],
                        ]
                    },
                    "active_topic": None,
                }
            }
        ],
        return_document=True,
    )
    if result is None or result.get("active_topic") is not None:
        raise HTTPException(status_code=404, detail="There is no active topic to mark as learned.")
    return {"topic": result["learned_topics"][-1]}


@app.delete("/api/topics/learned/{topic_id}")
def delete_learned_topic(
    topic_id: str,
    user: dict[str, str] = Depends(get_current_user),
) -> dict[str, str]:
    database = get_database()
    result = database.topics.update_one(
        {"_id": user["id"], "learned_topics.id": topic_id},
        {"$pull": {"learned_topics": {"id": topic_id}}},
    )
    if result.modified_count != 1:
        raise HTTPException(status_code=404, detail="That learned topic was not found.")
    return {"message": "The learned topic has been deleted."}
