/**
 * The localStorage key and shape that carry her details from the booking card
 * (ScheduleClient) to /session-booked and /payment-success.
 *
 * These two lines used to live in app/book/components/BookingFlow.tsx, the old
 * /book Rs 299 checkout. That component was retired (retired/2026-11/), and
 * only this constant and type were still imported by live pages, so they
 * moved here unchanged. The key string must never change: a woman midway
 * through booking has her details stored under it.
 */
export type Step1Data = {
    name: string;
    phone: string;
    email: string;
    thyroidCondition: string;
    thyroidDuration: string;
    mainGoal: string;
};

export const NATIVE_BOOKING_KEY = "thyroid_native_booking";
