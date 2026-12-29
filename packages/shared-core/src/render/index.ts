/**
 * `@scarn/shared-core/render`: pure renderers for the files a project's setup
 * writes.
 */
export {
  exportNameOf,
  RenderError,
  renderLibrarySetup,
  type RenderedFile,
  type RenderLibrarySetupInput,
} from "./render-library-setup";
export {
  renderCustomSetup,
  type CustomSetupRenderInput,
} from "./render-custom-setup";
