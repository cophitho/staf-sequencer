// Step type registry (Task 15). Import from here to get every family registered.
// To add a family: create builtins/<family>.ts that calls register() from '../catalog', then add one
// import line to builtins/index.ts.
import './builtins/index';
export { getStepType, register, stepTypes } from './catalog';
