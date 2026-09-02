import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig({
    plugins: [react(), VitePWA({ registerType: 'autoUpdate', includeAssets: ['pwa-icon.svg'], manifest: { name: '帧野工作台', short_name: '帧野工作台', description: '业务专员与组长的一站式业务工作台', lang: 'zh-CN', start_url: '/', scope: '/', theme_color: '#171a21', background_color: '#f4f5f7', display: 'standalone', orientation: 'any', icons: [{ src: '/pwa-icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }] } })],
    server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
});
