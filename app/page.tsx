import App from '@/components/App';
import { hasAlpaca } from '@/lib/data';

export const dynamic = 'force-dynamic';

export default function Page() {
  return <App alpaca={hasAlpaca()} />;
}
