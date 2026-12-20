//
// Tug-Bridging-Header.h — slim's C and Objective-C, seen from Swift.
//
// `libtugslim.a` is built by `tugslim/scripts/build.sh` (`just slim-build`),
// never by this project, which only consumes it: the target links the library
// and finds these headers under `tugslim/` through its header search paths.
// The app's build recipes run the script before `xcodebuild`, and the target's
// first build phase stops the build, naming the recipe, when the library is
// missing.
//

#include "slim.h"
#include "slim_components.h"

#import "SlimRenderer.h"
#import "SlimView.h"
