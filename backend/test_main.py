import base64
from copy import deepcopy
import hashlib
import json
import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch

from pydantic import ValidationError
from fastapi.testclient import TestClient

import main
from main import (
    GenerateRequest,
    GeneratedTopicContent,
    build_learning_analytics,
    generate_topic,
    get_learning_analytics,
    with_topic_difficulty,
)


class FakeTopics:
    def __init__(self, state):
        self.state = state
        self.query = None

    def find_one(self, query):
        self.query = query
        return self.state


class FakeDatabase:
    def __init__(self, state):
        self.topics = FakeTopics(state)


class ProfileUsers:
    def __init__(self):
        self.document = {"_id": "account-123"}
        self.update = None

    def update_one(self, query, update):
        self.update = deepcopy(update)
        if "$set" in update:
            self.document.update(update["$set"])
        if "$unset" in update:
            for key in update["$unset"]:
                self.document.pop(key, None)
        return SimpleNamespace(matched_count=1)


class ProfileDatabase:
    def __init__(self):
        self.users = ProfileUsers()


class FakeModels:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.calls = []

    def generate_content(self, **kwargs):
        self.calls.append(kwargs)
        return SimpleNamespace(text=next(self.responses))


class FakeGeminiClient:
    def __init__(self, responses):
        self.models = FakeModels(responses)
        self.closed = False

    def close(self):
        self.closed = True


class WorkflowTopics:
    def __init__(self):
        self.documents = {
            "user-a": {"_id": "user-a", "active_topic": None, "learned_topics": []},
            "user-b": {
                "_id": "user-b",
                "active_topic": None,
                "learned_topics": [
                    {"id": "existing-1", "topic": "Cell structure", "difficulty": "Beginner"},
                    {"id": "existing-2", "topic": "Photosynthesis", "difficulty": "Beginner"},
                ],
            },
        }
        self.queries = []

    def find_one(self, query):
        self.queries.append(deepcopy(query))
        return deepcopy(self.documents.get(query["_id"]))

    def update_one(self, query, update):
        self.queries.append(deepcopy(query))
        document = self.documents[query["_id"]]
        selected = update["$set"]["active_topic"]
        if any(
            topic.get("normalized_topic") == query["learned_topics.normalized_topic"]["$ne"]
            for topic in document["learned_topics"]
        ):
            return SimpleNamespace(matched_count=0)
        document["active_topic"] = deepcopy(selected)
        return SimpleNamespace(matched_count=1)

    def find_one_and_update(self, query, update, return_document):
        self.queries.append(deepcopy(query))
        document = self.documents[query["_id"]]
        active = document["active_topic"]
        if not active or active["id"] != query["active_topic.id"]:
            return None
        learned = deepcopy(active)
        learned.setdefault("difficulty", "Intermediate")
        learned["learned_at"] = datetime.now(timezone.utc)
        document["learned_topics"].append(learned)
        document["active_topic"] = None
        return deepcopy(document)


class WorkflowDatabase:
    def __init__(self):
        self.topics = WorkflowTopics()


class TopicDifficultyTests(unittest.TestCase):
    def test_generation_defaults_to_intermediate_and_rejects_unknown_levels(self) -> None:
        self.assertEqual(GenerateRequest(category="Biology").difficulty, "Intermediate")
        with self.assertRaises(ValidationError):
            GenerateRequest(category="Biology", difficulty="expert")

    def test_legacy_topics_default_to_intermediate(self) -> None:
        self.assertEqual(
            with_topic_difficulty({"topic": "Cell"}),
            {"topic": "Cell", "difficulty": "Intermediate"},
        )

    def test_analytics_group_topics_and_include_legacy_records(self) -> None:
        analytics = build_learning_analytics([
            {"difficulty": "Beginner"},
            {"difficulty": "Advanced"},
            {"difficulty": "Intermediate"},
            {"topic": "Legacy topic"},
        ])
        self.assertEqual(
            analytics,
            {
                "total_learned": 4,
                "beginner": 1,
                "intermediate": 2,
                "advanced": 1,
            },
        )

    def test_analytics_reads_only_the_authenticated_users_topics(self) -> None:
        database = FakeDatabase({"learned_topics": [{"difficulty": "Beginner"}]})
        with patch("main.get_database", return_value=database):
            analytics = get_learning_analytics({"id": "account-123"})

        self.assertEqual(database.topics.query, {"_id": "account-123"})
        self.assertEqual(analytics["total_learned"], 1)

    def test_generation_retries_invalid_and_wrong_level_topics(self) -> None:
        responses = [
            json.dumps({"topic": "Bad response", "explanation": "No difficulty."}),
            json.dumps({
                "topic": "Introduction to neural networks",
                "explanation": "A foundational overview.",
                "difficulty": "Beginner",
            }),
            json.dumps({
                "topic": "Neural architecture search",
                "explanation": "Optimize model structures with search strategies.",
                "difficulty": "Advanced",
            }),
        ]
        client = FakeGeminiClient(responses)
        database = FakeDatabase({"learned_topics": []})
        with (
            patch("main.get_database", return_value=database),
            patch("main.genai.Client", return_value=client),
            patch.dict("os.environ", {"GEMINI_API_KEY": "test-key"}),
        ):
            result = generate_topic(
                GenerateRequest(category="Artificial Intelligence", difficulty="Advanced"),
                {"id": "account-123"},
            )

        self.assertEqual(result.difficulty, "Advanced")
        self.assertEqual(result.topic, "Neural architecture search")
        self.assertEqual(len(client.models.calls), 3)
        self.assertIs(
            client.models.calls[0]["config"].response_schema,
            GeneratedTopicContent,
        )
        self.assertTrue(client.closed)

    def test_api_workflow_persists_difficulty_and_isolates_users(self) -> None:
        generated = {
            "topic": "Neural architecture search",
            "explanation": "Search strategies optimize neural network architectures.",
            "difficulty": "Advanced",
        }
        client = FakeGeminiClient([json.dumps(generated)])
        database = WorkflowDatabase()
        authenticated = {"id": "user-a", "email": "a@example.com", "username": "A"}
        original_override = main.app.dependency_overrides.get(main.get_current_user)

        def current_user():
            return authenticated.copy()

        main.app.dependency_overrides[main.get_current_user] = current_user
        try:
            with (
                patch("main.get_database", return_value=database),
                patch("main.genai.Client", return_value=client),
                patch.dict("os.environ", {"GEMINI_API_KEY": "test-key"}),
                TestClient(main.app) as api,
            ):
                response = api.post(
                    "/api/generate",
                    json={"category": "Artificial Intelligence", "difficulty": "Advanced"},
                )
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json(), generated)

                selected = api.post(
                    "/api/topics/select",
                    json={**response.json(), "category": "Artificial Intelligence"},
                )
                self.assertEqual(selected.status_code, 200)
                self.assertEqual(selected.json()["topic"]["difficulty"], "Advanced")
                self.assertEqual(api.get("/api/topics/active").json()["topic"]["difficulty"], "Advanced")

                learned = api.post(
                    "/api/topics/learned",
                    json={"topic_id": selected.json()["topic"]["id"]},
                )
                self.assertEqual(learned.status_code, 200)
                self.assertEqual(learned.json()["topic"]["difficulty"], "Advanced")
                self.assertIsNone(api.get("/api/topics/active").json()["topic"])
                self.assertEqual(
                    api.get("/api/topics/learned").json()["topics"][0]["difficulty"],
                    "Advanced",
                )
                self.assertEqual(
                    api.get("/api/topics/analytics").json(),
                    {"total_learned": 1, "beginner": 0, "intermediate": 0, "advanced": 1},
                )

                authenticated["id"] = "user-b"
                self.assertEqual(
                    api.get("/api/topics/analytics").json(),
                    {"total_learned": 2, "beginner": 2, "intermediate": 0, "advanced": 0},
                )
        finally:
            if original_override is None:
                main.app.dependency_overrides.pop(main.get_current_user, None)
            else:
                main.app.dependency_overrides[main.get_current_user] = original_override

        self.assertTrue(client.closed)
        self.assertTrue(all(query["_id"] in {"user-a", "user-b"} for query in database.topics.queries))


class ProfilePictureTests(unittest.TestCase):
    def test_picture_is_stored_with_sha256_digest(self) -> None:
        image_bytes = b"\x89PNG\r\n\x1a\nprofile"
        image_data = f"data:image/png;base64,{base64.b64encode(image_bytes).decode()}"
        database = ProfileDatabase()

        with patch("main.get_database", return_value=database):
            result = main.update_profile_picture(
                main.ProfilePictureRequest(image_data=image_data),
                {"id": "account-123"},
            )

        self.assertEqual(result["profile_picture_data"], image_data)
        self.assertEqual(result["profile_picture_hash"], hashlib.sha256(image_bytes).hexdigest())
        self.assertEqual(database.users.document["profile_picture_data"], image_data)
        self.assertEqual(database.users.document["profile_picture_hash"], result["profile_picture_hash"])

    def test_picture_rejects_mime_type_that_does_not_match_image_bytes(self) -> None:
        image_data = f"data:image/png;base64,{base64.b64encode(b'not a png').decode()}"
        with patch("main.get_database", return_value=ProfileDatabase()):
            with self.assertRaises(main.HTTPException) as error:
                main.update_profile_picture(
                    main.ProfilePictureRequest(image_data=image_data),
                    {"id": "account-123"},
                )

        self.assertEqual(error.exception.status_code, 400)

    def test_clearing_picture_removes_image_and_digest(self) -> None:
        database = ProfileDatabase()
        database.users.document.update({
            "profile_picture_data": "data:image/png;base64,",
            "profile_picture_hash": "digest",
        })

        with patch("main.get_database", return_value=database):
            result = main.update_profile_picture(
                main.ProfilePictureRequest(image_data=None),
                {"id": "account-123"},
            )

        self.assertEqual(result, {"profile_picture_data": None, "profile_picture_hash": None})
        self.assertNotIn("profile_picture_data", database.users.document)
        self.assertNotIn("profile_picture_hash", database.users.document)


if __name__ == "__main__":
    unittest.main()
