// the same rule as the generated vehicle.plate_normalised column: capitals and digits only
export const normalisePlate = (plate: string) => plate.toUpperCase().replace(/[^A-Z0-9]/g, "");
