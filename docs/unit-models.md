# Device models

The console and the phone pick a unit's model from a compact catalogue rather than an empty text
field. The catalogue lives in `packages/contract/src/plain/unitModels.ts` and is served at
`GET /v1/unit-models`. It holds model names, each one's protocol, the gateway profile it needs and
a one-sentence note; vendor parameter tables, firmware notes and wire captures stay out of this
repository (see [docs/devices.md](devices.md) and the gateway's
[profiles](../gateway/docs/profiles.md)). A picker offers that catalogue for the protocol, the
models the fleet already carries, and whatever an installer types, kept exactly as typed. A brand
never decides the protocol: every entry writes its own, and a model name changes no protocol by
itself.

## What the catalogue covers

| Brand     | Model                 | Kind   | Protocol  | Gateway profile | What is known and where support stops                                                                                                                              |
| --------- | --------------------- | ------ | --------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Teltonika | FMB920                | model  | teltonika | none            | Seeded FMB920 template: Ignition, Mileage, Power, Battery and Signal sensors; a new unit gets only the Teltonika defaults until the installer applies the template |
| Teltonika | FMB130                | model  | teltonika | none            | Seeded FMB130 template: as FMB920, with Input 1 and Temperature sensors                                                                                            |
| Teltonika | FMC130                | model  | teltonika | none            | Seeded FMC130 template: as FMB920, with Input 1 and Temperature sensors                                                                                            |
| Teltonika | FMC640                | model  | teltonika | `fmc6xx`        | Name it under `fmc6xx` by IMEI (`FS_PROFILE_IDENTS` or `FS_PROFILE_FILE`): GNSS status is IO 71, not IO 69                                                         |
| Teltonika | FMC650                | model  | teltonika | `fmc6xx`        | As FMC640                                                                                                                                                          |
| Teltonika | Other FMB/FMC tracker | family | teltonika | none            | Protocol takes it, but its IOs and sensors follow the model: nothing beyond the default sensors is promised                                                        |
| Streamax  | N9M                   | model  | n9m       | none            | A protocol of its own; no commands are sent to it, and its sensor template has no Mileage                                                                          |
| Streamax  | AD Plus               | family | n9m       | none            | A family name some Streamax recorders carry; same protocol as N9M, so the same limits                                                                              |
| Streamax  | Bus camera            | family | jt808     | `streamax-bus`  | Bus firmware on JT/T 808; the profile is assigned by terminal ID, and only its `0x0200` additions are read                                                         |

A model entry names one device; a family entry names a range the catalogue does not list one by
one. The picker groups the fleet's own values, catalogue models and families apart, and a fleet's
spelling or a custom name stays as it is even when the catalogue spells it differently. Command
templates only offer and cover exact device names: a family names no single model, so it is not
offered for a template, and matching is exact under trim-and-lowercase (`FMC130` covers neither
`FMC1300` nor `FMC130 Plus`).

## Commands and settings coverage

Commands are decided by protocol and gateway implementation, never by brand or model. The
contract's `COMMANDS_BY_PROTOCOL` is the authority:

| Protocol     | Commands a unit takes                                                                                                    | Gaps                                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| JT/T 808     | `position.request`, `reboot`, `config.get`                                                                               | No `output.set`, `config.set`, `custom` or `device.message`; `streamax-bus` reads only `0x0200` additions and not messages `0x0B01`–`0x0B0D` |
| Teltonika    | Every command except `device.message` (`output.set`, `config.get`, `config.set`, `reboot`, `position.request`, `custom`) | TCP only: a tracker set to UDP is not heard                                                                                                  |
| Streamax N9M | None                                                                                                                     | No commands are sent to it                                                                                                                   |
| Howen        | Not offered in model catalogue or unit creation                                                                          | H-protocol carries positions and alarms only: no commands, no video through the gateway                                                      |

Settings coverage is the protocol default sensors and the seeded templates in
[docs/devices.md](devices.md): the seeded Teltonika FMB920/FMB130/FMC130, JT/T 808 EH26 and
Streamax N9M templates (no Mileage entry; a unit keeps its own Storage sensor where not every
recorder sends the card fault). Saving a model name neither changes the protocol defaults nor
applies a template: the installer applies a template to the unit separately. A model the
catalogue does not list is not refused: a unit keeps whatever model name it had or was given, its
protocol's default sensors apply, and command template matching stays exact against the model
written on the template.

## Changing the catalogue

Edit `UNIT_MODELS` in `packages/contract/src/plain/unitModels.ts`, keep the entry's protocol and
profile truthful, update `plain/unitModels.test.ts`, regenerate `openapi.json` with
`pnpm --filter @routly/contract openapi`, and update the table above when coverage or a gap
changes. Raw vendor data and captures belong with the gateway's captures, not here.
