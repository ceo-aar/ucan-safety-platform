import assert from "node:assert/strict";

const base = (process.env.UCAN_API_URL ?? "http://127.0.0.1:8080/api").replace(/\/$/, "");
const checks = [
  {
    name: "health is public",
    path: "/healthz",
    expected: 200,
    verify: async (response) => {
      assert.deepEqual(await response.json(), { status: "ok" });
    },
  },
  { name: "report list requires authentication", path: "/reports", expected: 401 },
  { name: "evidence upload requires authentication", path: "/evidence/upload-session", method: "POST", expected: 401 },
  { name: "event stream requires authentication", path: "/events", expected: 401 },
  { name: "admin export requires authentication", path: "/admin/reports/export", expected: 401 },
  { name: "admin user list requires authentication", path: "/admin/users", expected: 401 },
  {
    name: "admin role changes require authentication",
    path: "/admin/users/123456789/role",
    method: "PATCH",
    expected: 401,
    body: { role: "ADMIN" },
  },
  {
    name: "cross-site report creation is rejected",
    path: "/reports",
    method: "POST",
    expected: 403,
    headers: { Origin: "https://attacker.invalid", "Sec-Fetch-Site": "cross-site" },
  },
];

for (const check of checks) {
  const response = await fetch(`${base}${check.path}`, {
    method: check.method ?? "GET",
    headers: { "Content-Type": "application/json", ...check.headers },
    ...(check.method === "POST" ? { body: "{}" } : {}),
    ...(check.method === "PATCH" ? { body: JSON.stringify(check.body) } : {}),
  });
  assert.equal(response.status, check.expected, `${check.name}: expected ${check.expected}, got ${response.status}`);
  await check.verify?.(response);
  console.log(`PASS ${check.name}`);
}
