// what Front Desk types most, for the browser's own suggestions; anything else can still be typed
export const CAR_MODELS: Record<string, string[]> = {
  Perodua: ["Myvi", "Axia", "Bezza", "Ativa", "Alza", "Aruz"],
  Proton: ["Saga", "Persona", "Iriz", "X50", "X70", "X90", "S70"],
  Honda: ["City", "Civic", "HR-V", "CR-V", "Accord", "BR-V", "WR-V"],
  Toyota: ["Vios", "Yaris", "Corolla Cross", "Camry", "Hilux", "Alphard", "Vellfire"],
  Nissan: ["Almera", "Serena", "X-Trail", "Navara"],
  Mazda: ["Mazda 2", "Mazda 3", "CX-3", "CX-5", "CX-8"],
  Mitsubishi: ["Triton", "Xpander", "ASX", "Outlander"],
  BMW: ["3 Series", "5 Series", "X1", "X3", "X5", "iX"],
  "Mercedes-Benz": ["A-Class", "C-Class", "E-Class", "GLA", "GLC", "GLE"],
  Audi: ["A3", "A4", "Q3", "Q5", "Q7"],
  Volkswagen: ["Golf", "Passat", "Tiguan", "Arteon"],
  Hyundai: ["Ioniq 5", "Tucson", "Santa Fe", "Staria"],
  Kia: ["Seltos", "Sportage", "Carnival", "EV6"],
  Lexus: ["ES", "NX", "RX", "UX"],
  Porsche: ["Macan", "Cayenne", "911", "Taycan"],
  Volvo: ["XC40", "XC60", "XC90", "S60"],
  Tesla: ["Model 3", "Model Y"],
  BYD: ["Atto 3", "Dolphin", "Seal"],
  Subaru: ["XV", "Forester", "Outback"],
  Ford: ["Ranger", "Everest"],
  MINI: ["Cooper", "Countryman"],
  "Land Rover": ["Defender", "Range Rover", "Discovery"],
};

export const CAR_MAKES = Object.keys(CAR_MODELS);

// the models for a typed make, matched without minding case
export const modelsOf = (make: string) =>
  CAR_MODELS[CAR_MAKES.find((m) => m.toLowerCase() === make.trim().toLowerCase()) ?? ""] ?? [];
