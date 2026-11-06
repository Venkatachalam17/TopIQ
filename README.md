# TOPIQ

TOPIQ generates fresh learning topics with Gemini and lets users track one active topic and their learned topics using MongoDB.

## Requirements

- Node.js 18 or newer and npm
- Python 3.10 or newer
- A Google Gemini API key
- A MongoDB connection URI and database

## Setup

### 1. Configure backend environment variables

The project includes `backend\.env` for local secrets. If it is missing, copy the example:

```powershell
Copy-Item backend\.env.example backend\.env
```

Set these values in `backend\.env`:

```env
GEMINI_API_KEY=your_gemini_api_key
MONGODB_URI=your_mongodb_connection_uri
MONGODB_DATABASE=topiq
JWT_SECRET=your_random_secret_at_least_32_characters
```

Generate a signing secret in PowerShell with:

```powershell
py -c "import secrets; print(secrets.token_urlsafe(48))"
```

Keep all secrets in the backend. Do not put them in frontend files or commit `.env`.

### 2. Start the backend

From the project root, create a virtual environment and install the backend packages:

```powershell
py -m venv backend\.venv
.\backend\.venv\Scripts\Activate.ps1
python -m pip install -r backend\requirements.txt
python -m uvicorn main:app --reload --app-dir backend
```

The API will be available at `http://localhost:8000`. Its health check is `http://localhost:8000/health`.

### 3. Start the frontend

Open a second PowerShell window in the project root:

```powershell
cd frontend
npm install
npm run dev
```

Open the local URL printed by Vite (usually `http://localhost:5173`). Vite forwards `/api` requests to the FastAPI server.

## Use

Register or log in and follow the interactive first-time walkthrough: it highlights the controls as you generate and select a topic, mark it learned, visit Learned Topics, and see how to delete a topic. The walkthrough can be skipped, and its final step can be completed without deleting your topic. The Active Topics page also shows your daily learning activity for the past year. You can permanently delete your account and its learning data from the navigation.

## API

The backend exposes registration and login routes under `/api/auth`, topic generation at `/api/generate`, and active, learned, and activity routes under `/api/topics`. Authenticated users can delete a learned topic or permanently delete their account. Requests other than registration and login require the bearer token returned by authentication.

MongoDB stores user accounts (with Argon2 password hashes) in `users` and each user's active/learned topic state in `topics`. No plaintext passwords are stored.
