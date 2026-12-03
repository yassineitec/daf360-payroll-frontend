import { AfterViewInit, Directive, ElementRef, OnDestroy, inject } from '@angular/core';

/**
 * Moves its host to the end of `document.body` (removed on destroy). For a `daf-drawer` placed
 * inside a page: any ancestor with a transform / filter becomes the containing block of a
 * `position: fixed` panel, which then covers only that block. Bindings keep working.
 */
@Directive({ selector: '[appBodyPortal]', standalone: true })
export class BodyPortalDirective implements AfterViewInit, OnDestroy {
  private readonly host = inject(ElementRef<HTMLElement>);
  ngAfterViewInit(): void { document.body.appendChild(this.host.nativeElement); }
  ngOnDestroy(): void { this.host.nativeElement.remove(); }
}
