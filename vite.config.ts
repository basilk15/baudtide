import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Keep production assets relative to dist/index.html so they resolve under
  // the stable baudtide://app origin. This is transparent to the Vite servers.
  base: './',
  plugins: [react()],
  build: {
    license: { fileName: 'THIRD-PARTY-LICENSES.md' },
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Keep React on the startup path and the two chart packages behind Visualize.
          includeDependenciesRecursively: false,
          groups: [
            { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'echarts', test: /[\\/]node_modules[\\/]echarts[\\/]/ },
            { name: 'zrender', test: /[\\/]node_modules[\\/]zrender[\\/]/ },
          ],
        },
      },
    },
  },
  clearScreen: false,
  server: { port: 1420, strictPort: true },
});
