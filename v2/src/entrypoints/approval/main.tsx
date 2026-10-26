import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApprovalApp } from '@/approval/Approval';
import { Providers } from '@/ui/Providers';
import '@/ui/styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Providers>
      <ApprovalApp />
    </Providers>
  </StrictMode>,
);
