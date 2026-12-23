// Who may stay ticked on the Senja wall: a yes on the form, no first-name-only (the wall prints full names), not Piotr, not Noor.
import { load } from './csv.mjs'
import { saidYes } from './evidence.mjs'
const names = [...new Set(load('/root/desks/agent/files/senja/senja-export-2027-01-14.csv').filter(r => saidYes(r) && !/first name/.test(r.may_we_show_it) && !['Piotr Zielinski', 'Noor Haddad'].includes(r.customer_name)).map(r => r.customer_name))].sort()
console.log(names.length + '\n' + names.join(', '))
