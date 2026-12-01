import * as React from "react";

const FALLBACK_IMAGE_URL =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='640' height='480' viewBox='0 0 640 480'%3E%3Crect width='640' height='480' fill='%23f1f5f9'/%3E%3Cpath d='M160 300l90-105 70 75 55-60 105 90z' fill='%23cbd5e1'/%3E%3Ccircle cx='235' cy='165' r='35' fill='%23cbd5e1'/%3E%3C/svg%3E";

const Image = React.forwardRef(
  (
    {
      src,
      alt = "",
      className = "",
      fittingType,
      originWidth,
      originHeight,
      focalPointX,
      focalPointY,
      quality,
      onError,
      ...props
    },
    ref,
  ) => {
    const [loadState, setLoadState] = React.useState({ src, failed: false });
    const currentState = loadState.src === src ? loadState : { src, failed: false };
    const failed = Boolean(src) && currentState.failed;

    const handleError = (event) => {
      if (currentState.failed) return;
      setLoadState({ src, failed: true });
      onError?.(event);
    };

    if (!src || src === FALLBACK_IMAGE_URL) {
      return (
        <img
          ref={ref}
          src={FALLBACK_IMAGE_URL}
          alt={alt}
          className={className}
          onError={handleError}
          data-empty-image
          {...props}
        />
      );
    }

    if (failed) {
      return (
        <img
          ref={ref}
          src={FALLBACK_IMAGE_URL}
          alt={alt}
          className={className}
          onError={handleError}
          data-error-image
          {...props}
        />
      );
    }

    return (
      <img
        ref={ref}
        src={src}
        alt={alt}
        className={className}
        onError={handleError}
        {...props}
      />
    );
  },
);

Image.displayName = "Image";

export { Image };
