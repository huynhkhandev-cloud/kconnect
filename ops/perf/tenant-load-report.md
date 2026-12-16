# Tenant load and query plans, KCON-348

On 16 December 2026, three consecutive runs of 30,000 requests across 100 workspaces met the NFR-TEN-001 target of p99 below 2 ms. One shorter run exceeded the target at 3.668 ms. Run the same checks on staging to measure the impact of network latency and host contention.

## Reproduce

Run these commands from the repository root after installing workspace dependencies and building the shared packages. Each invocation starts a fresh single-node MongoDB replica set, runs migrations and removes the temporary database on shutdown.

```sh
npm run build -w apps/api
node ops/perf/tenant-load.mjs 100 30000 2
```

The arguments select workspaces, measured requests and concurrent workers. The defaults are 100, 5,000 and 2. Measurements used Node 26.12.1 and MongoDB 8.3.16 on the same Mac. Each workspace has one owner, 100 tickets, 30 messages and one contact. The test reuses ticket codes and contact emails across workspaces.

## Tenant overhead

Workers cycle through the workspaces after 500 warm-up requests. Timing begins before JWT verification in TenantContextMiddleware and ends when TenantGuard and WorkspaceStatusGuard finish. It includes AsyncLocalStorage, live workspace and membership lookups and authorization. The benchmark supplies the authenticated user and excludes general authentication, transport, controller work and inbox queries. Percentiles use nearest rank in milliseconds. Throughput counts completed samples per second.

| Run                | Workers | Samples | Samples/s |   p50 |   p95 |   p99 |
| ------------------ | ------: | ------: | --------: | ----: | ----: | ----: |
| Before migration   |       2 |    5000 |      6297 | 0.285 | 0.471 | 0.764 |
| After migration    |       2 |    5000 |      6191 | 0.278 | 0.509 | 0.893 |
| Repeat             |       2 |    5000 |      3220 | 0.357 | 1.434 | 3.668 |
| Higher concurrency |       4 |    5000 |      6535 | 0.490 | 1.071 | 1.558 |
| Long run 1         |       2 |   30000 |      6453 | 0.251 | 0.493 | 1.004 |
| Long run 2         |       2 |   30000 |      7365 | 0.246 | 0.401 | 0.611 |
| Long run 3         |       2 |   30000 |      7343 | 0.246 | 0.378 | 0.617 |

Each run also read a 30-ticket page through the ticket repository for every workspace. All 100 pages per run contained only the expected workspace's tickets. The test checks that the tenant context clears after each request.

## Query plans

The script captures `explain('executionStats')` before Nest starts so that only migration indexes are available. Before migration 202612160025 the inbox used `idx_ws_tickets_code`, inspected 100 keys and 100 documents and sorted them to return 30. The new index orders active tickets by latest message and ID within each workspace. These six queries now run without a collection scan or a blocking sort.

| Query       | Winning index                           | Keys read | Documents read | Returned |
| ----------- | --------------------------------------- | --------: | -------------: | -------: |
| Membership  | `uq_workspace_members_workspace_user`   |         1 |              1 |        1 |
| Workspace   | `_id_`                                  |         1 |              1 |        1 |
| Inbox       | `idx_ws_tickets_inbox_last_message`     |        30 |             30 |       30 |
| Ticket code | `idx_ws_tickets_code`                   |         1 |              1 |        1 |
| Thread      | `idx_ws_ticket_messages_ticket_created` |        30 |             30 |       30 |
| Contact     | `idx_ws_contacts_email`                 |         1 |              1 |        1 |

The script exits with a failure if p99 reaches 2 ms, a tenant isolation assertion fails, or a query scans the collection, sorts in memory or reads more keys or documents than it returns.
