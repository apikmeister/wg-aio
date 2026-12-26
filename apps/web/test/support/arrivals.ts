import { myt } from "./club";

// Cheras on the morning of the 12th: two cars still to come, one paying its Deposit, one gone, one already in
const item = (n: number, start: string, plate: string | null, make: string, model: string, name: string) => ({
  id: `0193b6c0-0000-7000-8000-00000000${2000 + n}`,
  start: myt("2026-12-12", start),
  end: myt("2026-12-12", "20:30"),
  vehicle: { make, model, plate },
  customer: { id: `0193b6c0-0000-7000-8000-00000000${3000 + n}`, name, phone: "011-•••• 1001" },
  clash: false,
  services: [{ en: "Premium Car Wash" }],
  totalSen: 6000,
});
const booking = (status: string, ...rest: Parameters<typeof item>) => ({
  kind: "booking",
  ...item(...rest),
  status,
  suggestedMove: null,
});
export const ARRIVALS = {
  view: "full",
  pickDay: true,
  date: "2026-12-12",
  now: myt("2026-12-12", "08:00"),
  hours: { opensAt: "10:00", closesAt: "21:00" },
  bays: [
    {
      id: "0193b6c0-0000-7000-8000-000000002101",
      code: "W1",
      type: "wash",
      active: true,
      items: [
        booking("confirmed", 1, "11:30", "VBN 2201", "Perodua", "Myvi", "Lim Wei"),
        booking("tentative", 2, "13:00", "WKN 4410", "Honda", "HR-V", "Siti Walk-in"),
        booking("confirmed", 3, "15:00", null, "Toyota", "Vios", "Tan Mei Ling"),
      ],
    },
    {
      id: "0193b6c0-0000-7000-8000-000000002102",
      code: "G2",
      type: "general",
      active: true,
      items: [
        booking("confirmed", 4, "10:00", "WXY 8812", "Honda", "Civic FE", "Ahmad Rizal"),
        booking("no_show", 5, "08:30", "BMB 3307", "Perodua", "Bezza", "Kumar"),
        {
          kind: "job",
          ...item(6, "09:00", "VHR 5061", "Honda", "HR-V", "Wong"),
          status: "checked_in",
          booking: null,
          agreedWork: "proposed",
          detailer: null,
        },
      ],
    },
  ],
  queue: [],
};
