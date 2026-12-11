// The app imports its own modules without an extension ("./forecast"), as
// Next allows. Plain Node ESM does not, so tests load this hook first and it
// retries a relative import with ".js". Test-only; the app never loads it.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (e) {
      if (e?.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".") && !/\.[cm]?js$/.test(specifier)) {
        return next(`${specifier}.js`, context);
      }
      throw e;
    }
  },
});
