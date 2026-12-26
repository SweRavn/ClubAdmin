# 0089 — Our own maps

**Status:** Accepted (the maintainer's decision of 2026-12-26; P3.30, not
built). Widens ADR 0082, decision 9, from "My training" to every map. Builds
on ADR 0027 (web budgets), 0028 (the app) and 0034 (places).

**Context.** Places are shown with a link to OpenStreetMap: no map of our own,
no third-party script. My training needs maps, and a place, a meeting point
or a facility is easier to find on one. A map service would see the address
and the area of everybody who looks at a map, children included, and most
charge per view.

**Decision.**

1. **One file of our own.** The map is a Protomaps basemap made from
   OpenStreetMap, cut to the countries we serve, one PMTiles file in our own
   object storage. A tile is a range request to our own server. There is no
   tile server to run and no cost per view.
2. **MapLibre draws it:** MapLibre GL JS on the web (BSD-3-Clause) and
   MapLibre React Native in the app (MIT). The style, the fonts and the
   symbols are ours to serve too: a map fetches nothing from anybody else.
3. **The licence is kept.** The data is under the Open Database License. It
   may be copied and served, also by a service that costs money. Every map
   shows "© OpenStreetMap contributors" with a link, also in pictures and
   exports. We do not change the map's data, and what the clubs and the
   members have (places, routes) is a database of its own that is never put
   into the map's file.
4. **We never use OpenStreetMap's own tile servers.** Their policy forbids
   that for an app like ours, and downloading areas above all.
5. **The map is an addition, never the only way.** The address, the directions
   and the link to OpenStreetMap stay. A server without a map file, a page
   without JavaScript and a phone without a network show those, and a route
   is drawn on an empty background.
6. **Loaded when it is looked at.** The library is about 270 KB compressed and
   its worker 144 KB, more than a whole page may have. It is never part of a
   page's initial JavaScript: a map is opened with a tap, or loads when it
   scrolls into view on pages whose purpose is the map.
7. **No search for addresses** in the first version. A place is put on the map
   by hand. A geocoder is a service of its own, and a decision of its own.
8. **Nothing about who looked at what.** Requests for tiles carry no cookie,
   and the server does not log which tiles an address fetched.

**What must be tried first.** The size of the file for our countries (the
whole world is about 120 GB, and each level of zoom doubles a file); whether
the React Native library reads such a file from our server and from the
phone's own storage, since MapLibre's own offline packs do not work with this
kind of file.

**Consequences.** One more file to renew, a few times a year. The app gets a
native library, which needs a new build in the stores. Self-hosters fetch the
file with one command, or run without maps.

**Alternatives considered.** *A free public tile service:* no fee and no
limits, but no promise of being there, and it sees who looks. *A paid map
service:* a cost per view, one more sub-processor. *Leaflet with drawn
pictures:* a sixth of the size on the web, but needs a tile server that draws
pictures and gives nothing for the app.
