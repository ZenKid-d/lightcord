import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import './index.css'
import App from './app/App'
import { LocaleProvider } from './i18n'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
})

createRoot(document.getElementById('root')!).render(
  <LocaleProvider>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </LocaleProvider>,
)
