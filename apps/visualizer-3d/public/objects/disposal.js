// Dispose an object's subtree: geometry, material, and any canvas-backed
// texture map. The texture map dispose is load-bearing — PS1 textures are
// generated from canvases and leak GPU memory if skipped.
export function disposeObject(object) {
  object.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (obj.material.map) obj.material.map.dispose();
      obj.material.dispose();
    }
  });
}

// Remove and dispose every child of a group.
export function clearGroup(group) {
  while (group.children.length > 0) {
    disposeObject(group.children.pop());
  }
}
