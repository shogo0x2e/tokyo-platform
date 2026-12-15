import { defineConfig } from 'vite'

declare const process: { env: Record<string, string | undefined> }

// Keep the renderer cacheable independently from the station model.
export default defineConfig({
  base: process.env.VITE_BASE ?? '/tokyo-platform/',
  resolve:{
    alias:[{find:/^three$/,replacement:'three/webgpu'}]
  },
  server: {
    host: process.env.VITE_TUNNEL_HMR === '1' ? true : '127.0.0.1',
    port: 5326,
    strictPort: true,
    allowedHosts: ['.trycloudflare.com', ...(process.env.VITE_TUNNEL_HOST ? [process.env.VITE_TUNNEL_HOST] : [])],
    ...(process.env.VITE_TUNNEL_HMR === '1' ? { hmr: { clientPort: 443 } } : {}),
  },
  build:{
    rolldownOptions:{
      output:{
        codeSplitting:{
          groups:[
            {name:'three-core',test:/three\.core\.js$/,priority:3},
            {name:'three-tsl',test:/three\.tsl\.js$/,priority:2},
            {name:'three-renderer',test:/three\.(?:webgpu|module)\.js$/,priority:1}
          ]
        }
      }
    }
  }
})
