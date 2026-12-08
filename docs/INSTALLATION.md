# MediTrack Local LAN Installation & Deployment Guide

## 1. Prerequisites
- **Ubuntu Server 22.04 / 24.04 LTS** (recommended for dedicated clinic/hospital server) or **Windows 10/11 Pro** with Docker Desktop (WSL 2 backend).
- Minimum 4 CPU cores, 8 GB RAM, 100 GB SSD storage, static LAN IP address (e.g. `192.168.10.50`).
- Docker Engine 24+ and Docker Compose v2+.

## 2. Environment Configuration
1. Copy `deploy/.env.docker.example` to `deploy/.env`:
   ```bash
   cp deploy/.env.docker.example deploy/.env
   ```
2. Set strong passwords in `deploy/.env`:
   - `POSTGRES_PASSWORD`: 24+ character random database password.
   - `BACKUP_PASSPHRASE`: 32+ character passphrase stored offline in a secure vault.

## 3. Start MediTrack Stack
```bash
cd deploy
docker compose up -d --build
```
Apply Prisma database migrations and PostgreSQL Row-Level Security policies:
```bash
docker exec -it meditrack-backend npx prisma migrate deploy
docker exec -i meditrack-postgres psql -U meditrack_app -d meditrack < prisma/migrations/0001_initial_rls/migration.sql
```

## 4. Configure Local Network Access (`http://meditrack.local`)
- **Router / Local DNS (Recommended)**: Create an `A` record for `meditrack.local` pointing to the server's static LAN IP (`192.168.10.50`).
- **Workstation Hosts File (Small Clinics)**:
  - **Linux/macOS**: Add `192.168.10.50 meditrack.local` to `/etc/hosts`.
  - **Windows 10/11**: Open Notepad as Administrator and add `192.168.10.50 meditrack.local` to `C:\Windows\System32\drivers\etc\hosts`.

## 5. Initial Administrator Setup
Open `http://meditrack.local` on an authorized workstation. Because no hardcoded administrator passwords ship with MediTrack, the first-run setup screen prompts you to create your Organization, first Facility, and Platform Super Administrator account.

## 6. Updating MediTrack
1. Run an encrypted backup (`./deploy/scripts/backup.sh`).
2. Pull the updated release package.
3. Run `docker compose -f deploy/docker-compose.yml up -d --build`.
4. Apply any new migrations (`npx prisma migrate deploy`).
