import type { SizeClass } from "@/lib/handoff";

// common cars by Size Class, the first two as the short examples; the Branch confirms the size at check-in
export const SIZE_GUIDE: Record<SizeClass, string[]> = {
  S: ["Myvi", "Axia", "Bezza", "Saga", "Iriz"],
  M: ["Civic", "Vios", "City", "HR-V", "X50", "CX-5", "Ativa", "Corolla Cross", "Mazda 3", "Model 3"],
  L: ["CR-V", "X70", "Camry", "Aruz", "BMW X3", "BMW X5", "GLC", "Macan"],
  XL: ["Alphard", "Vellfire", "Fortuner", "Staria"],
};
