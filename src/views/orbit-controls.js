import { OrbitControls as ThreeOrbitControls } from 'three/addons/controls/OrbitControls.js';

// Three r180 looks up getRootNode() again on disconnect. React may already
// have detached the canvas, leaving its keyboard listeners on the document.
export class OrbitControls extends ThreeOrbitControls {
  connect(element) {
    super.connect(element);
    this.keyboardRoot = element.getRootNode();
  }
  disconnect() {
    this.keyboardRoot?.removeEventListener('keydown', this._interceptControlDown, {capture:true});
    this.keyboardRoot?.removeEventListener('keyup', this._interceptControlUp, {capture:true});
    this.keyboardRoot = null;
    super.disconnect();
  }
}
