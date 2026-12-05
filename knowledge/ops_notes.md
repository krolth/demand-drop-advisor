# N01 Provider outage rebound
When a platform provider is down, every player on that platform is disconnected at once. On recovery they all reconnect within about 10 minutes. Servers released during the outage cause failed sign-ons and a second wave of retries. Keep most of the fleet through the outage and the first 30 minutes after recovery.

# N02 Provider status page lag
The provider status page lags reality by a couple of minutes at both ends. A drop that starts before the page shows an outage may still be the provider. Re-check the page on the next cycle before releasing servers.

# N03 Certificate or auth failure on one platform
When our sign-in certificate or auth service fails for one platform, only that platform drops and our service health shows an auth error. Players reconnect as soon as it is fixed, similar to a provider outage, but the fix time is ours and usually shorter than a provider incident.

# N04 Global sign-on gateway fault
A fault in our own gateway drops every platform at the same moment and service health shows gateway errors. Retries are heavy after the fix. Hold the whole fleet until the gateway is healthy and the first reconnect wave has passed.

# N05 Planned maintenance
Announced maintenance empties servers on purpose. Players do not return until it ends, usually well after the window. Release servers once the window starts; the calendar lists the window.

# N06 Event ending
When a live event ends, players leave together and do not come back that evening. The calendar shows the end time. Release servers promptly; holding capacity costs money with no rebound.

# N07 Holiday periods
During school holidays the day runs higher than a normal day and evenings run longer. A forecast built from ordinary days will read a holiday as an anomaly. Check the calendar before reading a gap to forecast as a problem.

# N08 Unpopular patch
After an unpopular patch, population settles lower across platforms over about an hour and does not return the same day. Scale down in steps and confirm the level has held.

# N09 Unexplained drop
With no provider status change, no service errors and no calendar entry, a drop is unexplained. Shed capacity in part and watch the next two cycles; it may be an outage the status page has not caught up with.

# N10 Cost of holding
Idle servers cost money by the minute, and a partial scale-down after the first half hour of a likely rebound has usually cost little in unserved players. Prefer a partial scale-down to holding the whole fleet for hours.
