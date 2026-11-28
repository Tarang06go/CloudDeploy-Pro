# Verification record

The implementation is being rebuilt from revision `87b951b`. See the local commit history and the recorded test results below for verified milestones.

## Foundation

Verified on 2026-11-28 with pnpm 9.15.9, PostgreSQL 17, Docker Engine 29.1.3 and Compose 2.40.3 in Ubuntu WSL2. The Linux images installed from the frozen lockfile and started against an empty database. All six packages passed type checks and the production build. All 91 tests passed with real PostgreSQL, including schema creation, transitions and active-deployment uniqueness. The deployment smoke script created an nginx project, fetched the serving page and logs, redeployed, rolled back, stopped, restarted and deleted it. This benchmark exercised replacement deployments only.

## Release verification

With a 250 ms controller interval and a five-second readiness timeout, scripts/rollout-benchmark.mjs observed 94 healthy-rollout requests, 139 failed-rollout requests, 22 rollback requests and 89 during executor restart. Zero HTTP errors across 344 requests. The failed candidate used an unserved port and all 139 responses came from one unchanged hostname. Rollback took 2,047 ms. These are single-host, single-client results. Signed push replay, wrong-branch filtering and stale-event suppression passed through HTTP and PostgreSQL with a controlled branch-head lookup.
