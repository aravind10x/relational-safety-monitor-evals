// Pairing-domain aliases re-exported from the schema module.
import type { CONSTRUCTS, STRATA } from "../lib/schemas.js";
export type Construct = (typeof CONSTRUCTS)[number];
export type Stratum = (typeof STRATA)[number];
