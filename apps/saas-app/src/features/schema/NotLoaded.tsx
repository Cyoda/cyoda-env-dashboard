import { Alert, Button } from 'antd';
import { problemOf } from '../../api/cyodaProblem';

/** An export that could not be loaded: what is missing, cyoda-go's reason, and Try again. */
export function NotLoaded({ what, error, onAgain }: { what: string; error: unknown; onAgain(): void }) {
  return (
    <Alert
      type="error"
      message={`${what} could not be loaded.`}
      description={problemOf(error).detail}
      action={<Button size="small" onClick={onAgain}>Try again</Button>}
    />
  );
}
