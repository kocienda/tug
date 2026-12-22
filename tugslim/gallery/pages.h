/*
 * pages.h — the gallery's pages, each a function from a size to a list.
 */
#ifndef SLIM_GALLERY_PAGES_H
#define SLIM_GALLERY_PAGES_H

#include "slim.h"
#include "slim_components.h"
#include "slim_tokens.h"

/*
 * One state a page drew, for the pixel oracle: its name, the box the
 * component's draw returned, and what it is as a JSON object of the web
 * component's props (`{"c":"push-button","emphasis":"filled",…}`), so the
 * web side renders the same state at the same place without a table of its
 * own.
 */
typedef struct {
    char name[96];
    slim_rect rect;
    char spec[2048];
} slim_page_state;

typedef struct {
    slim_page_state *items;
    size_t count, capacity;
} slim_page_states;

void slim_page_states_free(slim_page_states *states);

typedef struct {
    const char *name;
    const char *summary;
    /* The page's natural size in points, for an offscreen render. */
    float width, height;
    /* The token the page's ground is painted with. */
    const char *background;
    /* Draws the page with `ui`'s theme and measurer, recording each state it
     * draws into `states` when that is not NULL. */
    void (*build)(slim_display_list *list, slim_ui *ui, float width, float height,
                  slim_page_states *states);
} slim_page;

/* The pages, ended by an entry whose name is NULL. */
extern const slim_page slim_pages[];

const slim_page *slim_page_named(const char *name);

#endif /* SLIM_GALLERY_PAGES_H */
