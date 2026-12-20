/// <reference types="vite/client" />
import type { PikoBridge } from '@shared/ipc'
declare global { interface Window { piko: PikoBridge } }
export {}
