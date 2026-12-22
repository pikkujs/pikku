import { pikkuSlides } from '@pikku/slides'
import Overview from './overview.js'
import Forecast from './forecast.js'

export const deck = pikkuSlides({
  title: 'Harbour review',
  theme: 'paper',
  slides: [
    { id: 'overview', component: Overview, notes: 'Open with the forecast.', transition: 'fade' },
    { id: 'forecast', component: Forecast, hidden: true },
  ],
})
