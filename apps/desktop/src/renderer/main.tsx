import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('OpenMusic root element is missing');
createRoot(root).render(<App />);
