# MediTrack Troubleshooting Guide

## 1. Cannot reach `http://meditrack.local` from LAN workstations
- Verify Nginx container is running: `docker ps | grep meditrack-frontend`.
- Confirm firewall permits TCP port 80/443 on the local server (`sudo ufw allow 80/tcp`).
- Verify workstation `hosts` file or local DNS resolves `meditrack.local` to the server LAN IP.

## 2. Database Connection Refused on Startup
- Ensure PostgreSQL container passed its healthcheck: `docker logs meditrack-postgres`.
- Confirm `DATABASE_URL` in `.env` matches `POSTGRES_PASSWORD`.

## 3. Account Locked After Failed Login Attempts
- An Organization or Facility Administrator can unlock and reactivate the user from **Administration -> Staff & Roles** or reset their temporary password.

## 4. Laboratory Reference Range Warnings
- New laboratory tests require explicit reference interval configuration and approval by a qualified **Laboratory Supervisor** before automated abnormal flagging activates.

## 5. Restoring from Encrypted Backup
- Verify the `.sha256` file matches the `.enc` archive and ensure `BACKUP_PASSPHRASE` matches the key used during backup creation.
