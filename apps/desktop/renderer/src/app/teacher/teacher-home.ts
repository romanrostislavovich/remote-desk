import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatInputModule } from '@angular/material/input';
import { TranslocoDirective } from '@jsverse/transloco';

@Component({
  selector: 'rd-teacher-home',
  imports: [MatButtonModule, MatCardModule, MatInputModule, TranslocoDirective],
  templateUrl: './teacher-home.html',
  styleUrl: './teacher-home.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TeacherHome {}
