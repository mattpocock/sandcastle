---
"@ai-hero/sandcastle": minor
---

v1's `seatbelt()` takes a new `create.unixSockets` option: absolute paths of host Unix sockets the sandbox may connect to, such as an ssh-agent's (`SSH_AUTH_SOCK`) or a gpg-agent's. Each socket is allowed by its exact path, after the sandbox's default socket deny. A container engine's socket stays denied even if listed. A path that isn't absolute throws at construction. The sockets are saved with the sandbox, so a reattached sandbox keeps them. The option is off by default, so the default profile is unchanged.
