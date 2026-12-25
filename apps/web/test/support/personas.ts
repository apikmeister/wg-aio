// made-up people with fake numbers, shaped like GET /api/demo/personas
export const PASSWORD = "demo-password-demo-password";

export const STAFF = [
  {
    kind: "staff",
    id: "0193b6c0-0000-7000-8000-000000000101",
    name: "Owner (demo)",
    role: "owner",
    branch: null,
    story: "Runs all three Branches.",
    identifier: "owner@example.test",
    password: PASSWORD,
  },
  {
    kind: "staff",
    id: "0193b6c0-0000-7000-8000-000000000102",
    name: "Siew Ling",
    role: "branch_manager",
    branch: { id: "0193b6c0-0000-7000-8000-000000000901", code: "chr", name: "Cheras" },
    story: "Cheras Branch Manager.",
    identifier: "siewling@example.test",
    password: PASSWORD,
  },
] as const;

export const CUSTOMERS = [
  {
    kind: "customer",
    id: "0193b6c0-0000-7000-8000-000000000201",
    name: "Ahmad Rizal",
    phone: "+601100001001",
    language: "en",
    story: "Books the Civic for Saturday.",
    enabled: true,
  },
  {
    kind: "customer",
    id: "0193b6c0-0000-7000-8000-000000000202",
    name: "Tan Mei Ling",
    phone: "+601100001002",
    language: "zh-CN",
    story: "Buys a car from Sales.",
    enabled: false,
  },
] as const;

export const ME = { uiLanguage: "en", theme: "light" };
