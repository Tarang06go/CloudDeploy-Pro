# Kavyr environments

The public [workspace](https://tarang06go.github.io/CloudDeploy-Pro/workspace/) runs the same Next.js navigation and theme as the local dashboard. GitHub Pages serves all seven routes when the host is stopped. The public build accepts only the configured HTTPS manager and Cognito client. The local operator dashboard continues to use the original API and Docker executor. The recorded Sydney benchmarks predate this management layer.

```mermaid
flowchart LR
  Browser --> Pages[GitHub Pages workspace]
  Browser -->|PKCE and MFA| Pool[Invite-only Cognito pool]
  Browser -->|Access token| API[HTTP API JWT authorizer]
  API --> Manager[Manager Lambda]
  Clock[EventBridge minute tick] --> Manager
  Manager --> Lease[(DynamoDB lease and quotas)]
  Manager -->|Pinned templates| CF[CloudFormation]
  CF --> Host[Private EC2 host]
  CF --> Jobs[S3 / SQS / Lambda / DynamoDB]
  Manager -->|Fixed SSM document| Host
  Host -->|Existing platform API| Jobs
  Browser -->|Signed upload and result| Images[Private S3 objects]
```

## Access and operations

Invited guests authenticate with an authorization-code flow and PKCE. Access tokens expire after 15 minutes. The active tab renews them with a refresh token held in memory. A page reload requires sign-in again. Administrators belong to the Cognito `administrators` group. Membership is checked from API Gateway's validated access-token claims. The manager keeps EC2 ingress closed and uses a fixed Systems Manager document to reach the existing API. The dedicated host's administrator password stays on the host.

Infrastructure offers 30-, 60- and 120-minute sessions. Launch requires explicit consent to permanent cleanup at expiry. Only one session may exist. The default is five launch requests per UTC day. Under Infrastructure, an administrator can set the limit from 0 to 48. Zero suspends new launches. Changes take effect immediately, preserve launches already counted today and leave active session deadlines intact. The count resets at midnight UTC. Raising the limit does not increase an approved spending allowance. Pause stops EC2 and retains the disk until the original deadline. Queued jobs and scheduled recovery may still execute. Resume preserves that deadline. An immediate release requires the exact session ID. DynamoDB serializes operations and expires interrupted locks. EventBridge reconciles stack progress, bootstrapping and readiness independently of the browser. A ready result requires an authenticated host check covering PostgreSQL, the container engine, MediaLab identity and the jobs API. If reconciliation repeatedly fails, inspect CloudFormation events, the manager's logs and retained session resources. Expiry is a cleanup request and cannot enforce a monetary cap.

Guests deploy one approved local image under an identity derived from their verified subject and the session. The host ignores caller-supplied project names, images and repository URLs. A guest can inspect their own releases, roll back, open their application playground and submit 2 MiB images. Keep invitations bounded. Sessions allow six workload changes per guest, 180 guest command submissions and one outstanding command per guest. The existing platform also bounds total projects and daily thumbnail submissions. Only public signed S3 upload/download URLs cross the boundary. Full operator configuration and logs remain in the private dashboard.

## First installation after spending approval

1. Verify the Sydney FREE plan, service eligibility, AWS credentials and approved spending thresholds. Review [the cost model](ON-DEMAND-COSTS.md). A budget notification is advisory.
2. Use a clean checkout of a revision already on the personal repository's main branch, with AWS CLI, Linux Docker/Buildx, Bash and Python 3. Set `EXPECTED_ACCOUNT`, `ALERT_EMAIL` and `MONTHLY_USD`. Run `bash deploy/manager/install.sh "install-$EXPECTED_ACCOUNT"` from a shell with the approved `clouddeploy-new` profile. It verifies identity and plan, packages the Linux worker ZIP, creates the budget first, uploads revision-pinned artifacts to private S3, then installs the dedicated provisioning role and controller. Keep the install role separate from the workload role.
3. Set GitHub Pages repository variables `MANAGER_API`, `LOGIN_DOMAIN` and `LOGIN_CLIENT` to the manager stack's `ManagerApi`, `LoginDomain` and `ClientId` outputs. Rerun **Public showcase**. None of these values is a secret.
4. Invite approved users using Cognito admin-create-user and verified email delivery. Add only the operator to the `administrators` group. Complete initial password and authenticator enrollment. Verify a guest receives HTTP 403 from POST /environment before accepting visitors.
5. Rehearse a short session. Observe launch and readiness, deploy the approved app under two separate identities, verify isolation, run a thumbnail, pause and resume, then close the browser ahead of expiry. Confirm both workload stacks, host disk, session bucket and password are gone. Repeat with an interrupted launch. Record AWS evidence only after these checks pass.

## Retiring the manager

First release the workload and verify deletion in Sydney. Removing the manager or its scheduler while a session exists disables reconciliation. Delete the manager stack and its provisioning role stack after release. The revision artifact bucket is retained deliberately. Verify its physical ID and ownership before emptying and deleting it and the assets stack. Remove the budget only if you no longer want its notifications. Clear the three Pages variables and rebuild the public workspace. Check Billing again after usage posts.

## Sydney rehearsal · November 29, 2026

Edge completed invited administrator and guest sign-in with MFA. Anonymous environment reads returned 401 and a guest launch returned 403. An administrator launched a 30-minute session. First boot reached ready after roughly 28 minutes, leaving little time for the guest. The guest deployed the approved application and uploaded an image. Its first worker attempt completed in 137 ms. S3 returned the 35,920-byte PNG, but the browser did not display the download before expiry.

At scheduled expiry the controller released the environment. CloudFormation reported DELETE_COMPLETE for the host and jobs stacks. Inventory found no active hosts, volumes, snapshots, Elastic IPs, launch templates, session buckets, queues, worker functions, worker tables or event-source mappings. The manager, private artifact storage, budget and provisioning role remain. Pause/resume was outside this rehearsal. The private AWS/SSM workflow is documented in [AWS.md](AWS.md).

The corrected guest UI retrieves a completed PNG into the browser while its signed URL is valid. The downloaded bytes stay available in that tab after workload expiry. During a live session, Refresh lists recent completed jobs so a guest can reopen a result. An Edge regression exercised upload, a pre-dispatch rate limit, completion, simulated expiry and a byte-for-byte file download using fixture services. The corrected browser path has yet to be repeated against a live worker. For the regression, build the Pages export with NEXT_PUBLIC_MANAGER_API=https://manager.test, NEXT_PUBLIC_LOGIN_DOMAIN=https://login.test and NEXT_PUBLIC_LOGIN_CLIENT=fixture, then run node scripts/browser-guest-download.mjs with Playwright and Edge configured.

## Repository applications

The Applications page sends an administrator-authorized command through the existing manager and host adapter to the platform API. The executor checks out a public GitHub commit, records build output, probes its HTTP endpoint and switches traffic to a healthy release. For a live repository project, a constrained outbound tunnel targets only its gateway hostname. The public address can change when the tunnel restarts and expires with the host. GitHub Pages and the manager keep their permanent URLs. Quick Tunnels are intended for demonstrations. [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

| Input | Deployment behavior |
|---|---|
| Root Compose file | Parses the supported services, builds, ports and named volumes. Use the private operator configuration for a public-service override. Stateful Compose releases replace their services. |
| Dockerfile or Containerfile | Honors stages and build context. An explicit port, EXPOSE or a single inherited TCP port identifies the HTTP listener. |
| Node / Express / Next.js | Uses the lockfile to choose the installer, runs the build script when present, then the start script or a conventional Node entry file. |
| Vite / Create React App | Runs the build script, then serves the dist or build directory with SPA fallback. |
| Python | Installs requirements or an installable pyproject and starts conventional Flask, FastAPI or Django applications with Gunicorn or Uvicorn. |
| Java | Builds an executable Maven JAR or a Gradle-wrapper Spring Boot bootJar using Java 21. |
| Static HTML | Copies supported web assets from a site containing index.html. |
| Multiple applications | Scans three directory levels. Select the target under Build overrides. A supported JavaScript workspace installs from its root lockfile. |

Runtime variables are encrypted in the tab for delivery through SSM. Existing environment names are visible to the administrator. Saving replaces the variable set; a redeployment applies the new values. Direct required-variable checks in conventional entry points can identify missing names. Applications that discover credentials dynamically, need build-time secrets, custom native dependencies, a separate database or persistent storage need application-specific configuration. Supply a Dockerfile when detection cannot establish a safe start command.

Session builds run under a dedicated rootless Docker user with a separate cache filesystem, memory, CPU and process limits. The build network blocks host, private-network and EC2 metadata access. The executor transfers a size-bounded built image to the runtime. Application containers have per-project networks, CPU/memory limits and no privileged mounts. The executor is trusted and shares the host kernel with workloads. Cloud sessions are for invited operators and reviewed public code. Hosts without the isolated daemon retain the trusted-repository configuration. Local mode remains available for development.
