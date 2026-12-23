/** What reading means in Muslin, said beside the choice "Look only" on /agents/keys. */
const customers = ' It also reads what your customers wrote, said or filmed for you, with their names, even before you publish it.'

/** The shared page says what holds for every tool of this kind. This adds the sentence that holds only here. */
export const withCustomerWords = (page: Response): Response =>
  new HTMLRewriter().on('#access-look > p', { element(choice) { choice.append(customers) } }).transform(page)
