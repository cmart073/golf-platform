// Where request emails go (FL-31, FL-85): the public brand address, which
// Email Routing forwards to Chris. Must match destination_address on the
// EMAIL binding in wrangler.toml. Kept in its own file because a Worker's
// main file may export only handlers (Cloudflare refuses anything else).
export const TO = "chris@fairwayslive.com";
