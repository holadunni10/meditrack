#!/usr/bin/env bash
set -euo pipefail

# MediTrack Initial Administrator Bootstrap Verification Script
# Guides local operators through verifying database readiness and opening the first-run claim screen.

echo "[MediTrack Setup] Checking backend health..."
curl -fsS http://localhost:3000/api/health || {
  echo "Backend is not reachable on port 3000. Ensure Docker services are running." >&2
  exit 1
}

echo ""
echo "[MediTrack Setup] Open http://meditrack.local (or http://localhost) in your browser."
echo "On first launch with an empty database, the Initial System Setup screen will prompt you to:"
echo "  1. Register the primary Organization and Healthcare Facility."
echo "  2. Create the Platform Super Administrator account with a strong password."
echo "No hardcoded default administrator passwords exist in this installation."
