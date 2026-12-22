Real lens-cap frames, used to test against the noise of an actual sensor.

Source: "Nikon Z 30 dark frames" by Khang Ly, CC BY 4.0,
https://huggingface.co/datasets/khangly/z30-dark-frames (`t78/dark_iso1000_{0p0666667,0p125,0p166667}s.nef`)

Changes: demosaiced at half size with rawpy (camera white balance, no automatic brightening, gamma 2.222/4.5),
brightened 8× or 32× as an automatic gain would, converted to 8-bit luminance, cropped to 640 × 360.
Files are gzip-compressed bytes, one per pixel, row by row. All files show the same part of the sensor.
