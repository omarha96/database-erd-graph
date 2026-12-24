import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import '@fontsource-variable/space-grotesk';
import { applyTheme } from './ui/index.js';
import './styles.css';
import theme from './theme.config.js';
import App from './App.jsx';

applyTheme(theme);

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ReactFlowProvider>
      <App />
    </ReactFlowProvider>
  </StrictMode>,
);
