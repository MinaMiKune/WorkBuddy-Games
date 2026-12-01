import './ui/styles.css'
import { bootstrap } from './app/bootstrap'

bootstrap(document.getElementById('app'), document.getElementById('view') as HTMLCanvasElement | null)
