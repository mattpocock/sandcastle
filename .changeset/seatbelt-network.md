---
"@ai-hero/sandcastle": minor
---

`seatbelt()` takes a new `network` option: `"host"` (the default, the same as before) or `"none"`. With `"none"`, a sandbox gets no IP traffic at all: it can't open outbound connections, accept inbound ones or bind a port, not even on the host's `localhost`, which a Seatbelt sandbox shares. Unix sockets are unchanged. Any other value throws at construction.
