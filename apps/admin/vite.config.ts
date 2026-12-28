import {defineConfig} from 'vite'
export default defineConfig({envPrefix:['VITE_ENVIRONMENT'],resolve:{dedupe:['react','react-dom']},server:{host:'127.0.0.1',port:5173,strictPort:true,proxy:{'/api':{target:'http://127.0.0.1:4810',changeOrigin:false}}}})
