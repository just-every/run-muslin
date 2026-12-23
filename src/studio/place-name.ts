/** Each step of a walkthrough is recorded under the walkthrough's place, its ID and the step's number. People read the place. */
export const plainPlace=(destination:string)=>destination.replace(/ · [0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12} · \d+$/,'')
