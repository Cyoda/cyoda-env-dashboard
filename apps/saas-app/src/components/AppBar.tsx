import { Link, useLocation } from 'react-router-dom';
import { MODELS, placeOf } from '../addresses';
import { useSession } from '../auth/useSession';
import { AppLogo } from './AppLogo';
import { EntityIdBox } from './EntityIdBox';
import { ModelMenu } from './ModelMenu';
import { ModelTabs } from './ModelTabs';
import { PersonMenu } from './PersonMenu';
import './AppBar.scss';

/** The bar at the top of every page: the model and its views, an entity by its id, the environment and the person. */
export function AppBar() {
  const place = placeOf(useLocation().pathname);
  const { session } = useSession();
  return (
    <header className="app-bar">
      <Link to={MODELS} aria-label="Cyoda, all models" className="app-bar__logo">
        <AppLogo size="m" />
      </Link>
      <ModelMenu place={place} />
      <div className="app-bar__views">
        <ModelTabs place={place} />
        <EntityIdBox />
      </div>
      <span className="app-bar__environment" title={session?.environmentName}>{session?.environmentName}</span>
      <PersonMenu />
    </header>
  );
}
