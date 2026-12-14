# ADR-0008: Host in an India region

- Status: Accepted
- Date: 2026-12-15

## Decision
- Run on a server in India (e.g. AWS Mumbai or DigitalOcean Bangalore) with docker-compose.
- Object storage is S3-compatible.

## Context
- Government sites may block foreign or cloud IPs. The first step of Feature003 checks reachability from the server.
- The audience is in India.
