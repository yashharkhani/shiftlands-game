// Which world the game runs on: the city (src/city) by default; the wild country (src/world) with ?world=wild.
// (`?devworld` is gone; the stand-in lives in src/missions/dev-world.ts for the missions tests.)
import type * as THREE from 'three/webgpu';
import type { World, WorldOptions } from './contract';
import { createWorld as createCity } from '../city';
import { createWorld as createWild } from '../world';

const wild = typeof location !== 'undefined' && new URLSearchParams(location.search).get('world') === 'wild';
export function createWorld(scene: THREE.Scene, opts: WorldOptions): World { return wild ? createWild(scene, opts) : createCity(scene, opts); }
