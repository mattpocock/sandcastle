---
"@ai-hero/sandcastle": patch
---

`docker()` and `podman()` say why they couldn't check for the image, instead of reporting every failure as "Image '…' not found locally. Build it first…". When the engine can't be reached or its CLI isn't installed, the error says so. Any other failure includes the engine's own message. An image that really is missing keeps the old message.
