# TOPIQ

TOPIQ generates fresh, difficulty-matched learning topics with Gemini and lets users track one active topic and their learned topics using MongoDB. The profile includes a user-specific learning analytics dashboard.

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

## Deploy on Render

Deploy the backend and frontend as separate Render services from this repository.

### 1. Prepare MongoDB Atlas

Create a MongoDB database and database user. Add the connection URI, including the username and password, as the backend's `MONGODB_URI` environment variable. Configure Atlas Network Access to allow connections from your Render backend; restrict this to Render's outbound IP ranges when available.

### 2. Create the backend web service

In Render, create a **Web Service** connected to this repository with:

- **Root Directory:** `backend`
- **Runtime:** Python
- **Build Command:** `pip install -r requirements.txt`
- **Start Command:** `python -m uvicorn main:app --host 0.0.0.0 --port $PORT`

Add these environment variables to the backend service:

| Key | Value |
| --- | --- |
| `GEMINI_API_KEY` | Your Gemini API key |
| `MONGODB_URI` | Your MongoDB Atlas connection URI |
| `MONGODB_DATABASE` | `topiq` (or your chosen database name) |
| `JWT_SECRET` | A random secret of at least 32 characters |
| `CORS_ORIGINS` | Your frontend origin, e.g. `https://topiq-frontend.onrender.com` |

Keep the backend URL Render assigns; it will look like `https://<backend-name>.onrender.com`. Verify it by opening `/health` and checking for `{"status":"ok"}`.

### 3. Create the frontend static site

Create a **Static Site** connected to the same repository with:

- **Root Directory:** `frontend`
- **Build Command:** `npm install && npm run build`
- **Publish Directory:** `dist`

Add this environment variable to the static site before its first deploy:

| Key | Value |
| --- | --- |
| `VITE_API_BASE_URL` | The backend URL, e.g. `https://<backend-name>.onrender.com` |

After the static site deploys, set the backend's `CORS_ORIGINS` to the exact frontend origin Render assigned (no trailing slash), then redeploy the backend. If you add a custom frontend domain, update `CORS_ORIGINS` to include that origin as well (comma-separated for multiple origins).

The frontend reads `VITE_API_BASE_URL` at build time, so redeploy it after changing that value. Do not put Gemini, MongoDB, or JWT secrets in frontend environment variables.

## Use

Register or log in, choose Beginner, Intermediate, or Advanced when generating a topic, and follow the interactive first-time walkthrough. It highlights how to generate and select a topic, mark it learned, visit Learned Topics, and delete a topic. The walkthrough can be skipped, and its final step can be completed without deleting your topic. The Profile workspace lets you add a profile picture and view your username and email. Its Dashboard shows learned-topic analytics and daily activity for the past year; Privacy / security contains password changes and account deletion. Log out from the bottom of the Profile workspace.

## API

The backend exposes registration and login routes under `/api/auth`, topic generation at `/api/generate`, and active, learned, activity, and difficulty analytics routes under `/api/topics`. Generation accepts a `difficulty` value of `Beginner`, `Intermediate`, or `Advanced` (defaulting to `Intermediate`). Authenticated users can update or remove their profile picture at `/api/auth/profile-picture`, delete a learned topic, or permanently delete their account. Profile pictures are limited to PNG, JPEG, GIF, or WebP images under 2 MB; MongoDB stores the image data and its SHA-256 digest. Requests other than registration and login require the bearer token returned by authentication.

MongoDB stores user accounts (with Argon2 password hashes) in `users` and each user's active/learned topic state, including difficulty, in `topics`. Older topics without a difficulty are returned and counted as Intermediate. No plaintext passwords are stored.
