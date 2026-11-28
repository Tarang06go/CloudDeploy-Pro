# Verification record

The implementation is being rebuilt from revision `87b951b`. See the local commit history and the recorded test results below for verified milestones.

## Foundation

Verified on 2026-11-28 with pnpm 9.15.9, PostgreSQL 17, Docker Engine 29.1.3 and Compose 2.40.3 in Ubuntu WSL2. The Linux images installed from the frozen lockfile and started against an empty database. All six packages passed type checks and the production build. All 91 tests passed with real PostgreSQL, including schema creation, transitions and active-deployment uniqueness. The deployment smoke script created an nginx project, fetched the serving page and logs, redeployed, rolled back, stopped, restarted and deleted it. This benchmark exercised replacement deployments only.
