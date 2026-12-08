// a Point is worth RM0.05
export const SEN_PER_POINT = 5;

// Points are spent in steps of 20 (RM1), at least 100 (RM5) at a time
export const POINTS_STEP = 20;
export const POINTS_MIN = 100;

// what screens are told, so they shape a slider the same way
export const POINTS_RULE = { step: POINTS_STEP, min: POINTS_MIN, senPerPoint: SEN_PER_POINT };

export const spendableStep = (points: number) => points === 0 || (points >= POINTS_MIN && points % POINTS_STEP === 0);
