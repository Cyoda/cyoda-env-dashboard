import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { prepareBrowserState } from './auth/startup';
import 'antd/dist/reset.css';
import './main.scss';


// CRITICAL: Import fixed columns override LAST to ensure maximum specificity
import './fixed-columns-override.css';

prepareBrowserState();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
