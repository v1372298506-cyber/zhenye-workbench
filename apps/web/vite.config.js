import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig({
    plugins: [react(), VitePWA({ registerType: 'autoUpdate', manifest: { name: '帧野工作台', short_name: '帧野工作台', theme_color: '#171a21', background_color: '#f4f5f7', display: 'standalone', icons: [] } })],
    server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
});
