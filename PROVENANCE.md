# Provenance

This is a curated research export from the private Elfu development repository.
It includes the small runtime-validator slice that P1 directly exercises.
The product UI, server and provider integrations, credentials, agent session
histories, the 15 MB P3 operational cost log, and signed rater attestations are
not included. P2's smaller construction log is retained because its
reproduction script verifies it as an integrity artifact.

The export was prepared from source commit:

```
da3cb15dceb003ff580a5178f3cf4d90db08b544
```

The article and its headline detection chart were working-tree additions at the
time of export. Their content is committed directly in this repository.

Original preregistration anchors:

| Study | Original anchor |
|---|---|
| P1 | `f21d6c3` |
| P1.5 | `a9280e4` |
| P2 | `768df1e` |
| P3 | `ec60fb3` |

P3 was sealed at original commit `d945cf9`.

This snapshot repository does not preserve the private repository's Git
history, so those short commit identifiers are documentary references rather
than objects available here. The frozen hash manifests, seal manifests, raw
records, and zero-provider reproduction scripts remain intact. The reproduction
commands recheck those hashes locally.
