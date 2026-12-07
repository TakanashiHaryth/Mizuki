# Startup and reconnection — 13 October 2026

The observed slow starts involved WhatsApp timeout code 408 and repeated reconnect attempts with a delay that reached 60 seconds. The log does not establish the underlying network failure. Successful starts before this change took about 2.5 seconds.

Reconnects now use delays of 2, 4, 8 and at most 15 seconds. Supervisor crash recovery also caps its retry delay at 15 seconds. Async reconnect startup failures are handled and retried; shutdown cancels pending retry work.

The WhatsApp version lookup now has a five-second request timeout and abort deadline. Successful version lookups are reused for five minutes during reconnection. Failed lookups use Baileys' bundled fallback and remain eligible for refresh.

Validation: TypeScript build passed; startup and operation tests passed (8 passed, 1 real-session test intentionally skipped). After user-authorized live launch through the managed supervisor, WhatsApp connected 2.10 seconds after process launch and the Console bridge reported ready.

These changes shorten waits during recovery. They do not remove the need for a working network, PostgreSQL and a valid paired WhatsApp session.
