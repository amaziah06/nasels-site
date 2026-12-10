# NASELS Class Hub

Admin login (change it on Render with ADMIN_USER / ADMIN_PASS):
  username: admin
  password: Nasels@2026

## Deploy on Render
1. Upload this folder to a GitHub repository.
2. Render > New > PostgreSQL (free). Copy its Internal Database URL.
3. Render > New > Web Service > pick the repo.
   Build command: npm install      Start command: node server.js
4. Environment variables:
   DATABASE_URL = (the Internal Database URL)
   ADMIN_USER   = admin
   ADMIN_PASS   = (your own strong password)
   SESSION_SECRET = (any long random text)
5. Deploy. Log in at /admin.

Without DATABASE_URL, data is lost every time Render restarts the free service.
