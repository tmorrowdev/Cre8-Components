import { createContext, useContext } from 'react';

const PortalRoot = createContext<HTMLElement | null>(null);
export const PortalProvider = PortalRoot.Provider;
export const usePortalRoot = () => useContext(PortalRoot);
