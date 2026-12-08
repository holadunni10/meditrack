# MediTrack Administrator Manual

## 1. Multi-Organization & Multi-Facility Isolation
- Each organization owns one or more facilities (General Hospital, Specialist Hospital, Primary Healthcare Clinic, Private Clinic, Diagnostic Centre, Medical Laboratory).
- Every patient record, encounter, vital sign, lab order, diagnostic report, prescription, inventory batch, and invoice is tagged with `organization_id` and `facility_id`.
- PostgreSQL Row-Level Security (`app.current_facility_id`) and backend middleware prevent cross-facility access even on direct API requests.

## 2. User Roles & Permissions
MediTrack enforces 14 roles:
1. Platform Super Administrator
2. Organization Administrator
3. Facility Administrator
4. Receptionist
5. Doctor
6. Nurse
7. Medical Records Officer
8. Laboratory Scientist
9. Laboratory Supervisor
10. Radiologist
11. Pharmacist
12. Accountant
13. Auditor
14. Patient

## 3. Security Controls
- **Passwords**: Salted `scrypt` hashing (`N=16384, r=8, p=1`), mandatory minimum complexity, and forced password reset flags.
- **Account Lockout**: 5 consecutive failed logins trigger temporary lockout and security audit alerts.
- **Session Expiration**: Configurable idle/absolute timeout (default 30 minutes) backed by server-side `user_sessions`.
- **Emergency Access ("Break-Glass")**: Clinical staff can request time-limited emergency access with mandatory justification; every break-glass view is permanently logged for Auditor review.

## 4. Encrypted Backups & Restore
- **Automated Backup**: Schedule `deploy/scripts/backup.sh` via `cron` nightly. Archives are compressed and encrypted with AES-256-CBC (PBKDF2) plus SHA-256 checksums.
- **In-App Backup Console**: Facility and Platform Administrators can trigger and download encrypted `.mtbak` archives and verify restore integrity from **Administration -> Backups**.
